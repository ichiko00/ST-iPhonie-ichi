// Full-screen image viewer shared by the tavern page (pictures in the chat) and the phone (album, drawing app).
// It grows from where the picture was on the page (`from`) to the whole screen (as big as fits, small pictures too),
// then zooms freely: wheel, pinch or the buttons; drag to move; double-click or double-tap switches between that size
// and 2.5x; a single tap hides or shows the bars. As on a phone, there is no reset button: pinched (or wheeled)
// smaller than the screen, the picture springs back to it when let go. Not zoomed in, a swipe down puts the picture
// away (back into its place on the page) and a swipe up shows its details (参数); down again hides them.
// The picture sits between the top bar and the bottom bar, so the bars never cover it at its opening size.
// It brings its own styles, so it works in any document.

const STYLE_ID = 'myphone-viewer-style';
const CSS = `
.myphone-viewer{position:fixed;top:0;left:0;width:100vw;height:100vh;height:100dvh;z-index:40000;background-color:rgba(8,10,20,.94);touch-action:none;user-select:none;-webkit-user-select:none;overscroll-behavior:contain;font:14px/1.4 "PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#fff}
.myphone-viewer[data-expanded]{background-color:#080a14}
.myphone-viewer:fullscreen{width:100%;height:100%}
.myphone-viewer img{position:absolute;left:0;top:0;max-width:none;max-height:none;transform-origin:0 0;will-change:transform;cursor:grab;-webkit-user-drag:none}
.myphone-viewer[data-dragging] img{cursor:grabbing}
.myphone-viewer-top{position:absolute;top:max(12px,env(safe-area-inset-top));left:12px;right:12px;min-height:44px;display:flex;align-items:center;gap:8px;pointer-events:none}
.myphone-viewer-top>*{pointer-events:auto}
.myphone-viewer-top .myphone-viewer-count{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);margin:0;padding:6px 12px;border-radius:999px;background:rgba(20,24,40,.7);font-variant-numeric:tabular-nums;font-weight:700;pointer-events:none}
.myphone-viewer-bar{position:absolute;left:50%;bottom:max(14px,env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:4px;border-radius:24px;background:rgba(20,24,40,.8);box-shadow:0 8px 24px rgba(0,0,0,.4);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);max-width:calc(100vw - 24px);flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
.myphone-viewer-bar::-webkit-scrollbar{display:none}
.myphone-viewer-top,.myphone-viewer-bar,.myphone-viewer-info,.myphone-viewer-menu,.myphone-viewer-caption{transition:opacity .2s}
.myphone-viewer:not([data-pulling]){transition:background-color .25s}
.myphone-viewer:is([data-chrome=off],[data-pulling],[data-leaving]) :is(.myphone-viewer-top,.myphone-viewer-bar,.myphone-viewer-info,.myphone-viewer-menu,.myphone-viewer-caption){opacity:0;pointer-events:none}
.myphone-viewer[data-leaving] img{transition:transform .28s cubic-bezier(.23,1,.32,1),opacity .2s}
.myphone-viewer:is([data-info],[data-menu]) .myphone-viewer-caption{display:none}
.myphone-viewer-caption{position:absolute;left:12px;right:12px;bottom:calc(max(12px,env(safe-area-inset-bottom)) + 66px);max-height:30%;overflow:auto;margin:0;padding:9px 13px;border-radius:14px;background:rgba(20,24,40,.78);color:#fff;font-size:13px;line-height:1.6;white-space:pre-wrap;user-select:text;-webkit-user-select:text}
/* all:unset makes pointer-events inherit (none from the top bar): buttons say auto themselves, and none while hidden. */
.myphone-viewer[data-chrome=off] button{pointer-events:none}
.myphone-viewer button{all:unset;pointer-events:auto;box-sizing:border-box;flex-shrink:0;min-width:40px;height:44px;padding:0 12px;border-radius:999px;display:inline-grid;place-items:center;cursor:pointer;color:#fff;font-weight:700;white-space:nowrap}
.myphone-viewer button:hover{background:rgba(255,255,255,.12)}
.myphone-viewer button:focus-visible{outline:2px solid #7cc4ff;outline-offset:2px}
.myphone-viewer button:disabled{opacity:.35;cursor:default}
.myphone-viewer button[data-danger]{color:#ff9cb8}
.myphone-viewer [hidden],.myphone-viewer-bar[hidden],.myphone-viewer-menu [hidden]{display:none!important}
.myphone-viewer button[aria-expanded=true]{background:rgba(124,196,255,.26)}
.myphone-viewer-top button{background:rgba(20,24,40,.7)}
.myphone-viewer-top button[aria-pressed=true]{background:rgba(124,196,255,.3)}
.myphone-viewer .myphone-viewer-close{margin-left:auto;font-size:22px}
.myphone-viewer [data-v=prev],.myphone-viewer [data-v=next]{font-size:24px;font-weight:400}
.myphone-viewer output{flex-shrink:0;min-width:48px;text-align:center;font-variant-numeric:tabular-nums;opacity:.85}
.myphone-viewer-info{position:absolute;left:12px;right:12px;bottom:calc(max(14px,env(safe-area-inset-bottom)) + 60px);max-height:min(45vh,380px);overflow:auto;padding:12px 14px;border-radius:16px;background:rgba(20,24,40,.92);box-shadow:0 8px 24px rgba(0,0,0,.4);font-size:13px;line-height:1.6;user-select:text;-webkit-user-select:text;touch-action:pan-y}
.myphone-viewer[data-nobar] .myphone-viewer-info{bottom:max(12px,env(safe-area-inset-bottom))}
@media(prefers-reduced-motion:no-preference){.myphone-viewer-info{animation:myphone-sheet .28s cubic-bezier(.23,1,.32,1)}}
@keyframes myphone-sheet{from{transform:translateY(24px);opacity:0}}
.myphone-viewer-info dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0}
.myphone-viewer-info dt{opacity:.65;white-space:nowrap}
.myphone-viewer-info dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.myphone-viewer-menu{position:absolute;left:50%;bottom:calc(max(14px,env(safe-area-inset-bottom)) + 60px);transform:translateX(-50%);width:min(324px,calc(100vw - 24px));max-height:min(62vh,440px);display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;padding:10px;border-radius:18px;border:1px solid rgba(255,255,255,.12);background:rgba(20,24,40,.94);box-shadow:0 12px 32px rgba(0,0,0,.48);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);touch-action:pan-y;overscroll-behavior:contain}
@media(prefers-reduced-motion:no-preference){.myphone-viewer-menu{animation:myphone-menu-sheet .22s cubic-bezier(.23,1,.32,1)}}
@keyframes myphone-menu-sheet{from{transform:translate(-50%,16px);opacity:0}to{transform:translate(-50%,0);opacity:1}}
.myphone-viewer-menu-main{display:flex;flex-direction:column;gap:10px;overflow-y:auto;min-height:0}
.myphone-viewer-menu-sub{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:hidden}
.myphone-viewer-menu-sec+.myphone-viewer-menu-sec{padding-top:9px;border-top:1px solid rgba(255,255,255,.1)}
.myphone-viewer-menu-head{font-size:11px;font-weight:700;letter-spacing:.05em;color:rgba(255,255,255,.58);padding:0 4px 6px}
.myphone-viewer-menu-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.myphone-viewer-menu .myphone-viewer-mbtn{width:100%;min-width:0;min-height:44px;height:auto;padding:9px 11px;border-radius:12px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.06);display:flex;align-items:center;justify-content:center;gap:6px;font-size:13px;font-weight:600;line-height:1.25;white-space:normal;text-align:center}
.myphone-viewer-menu .myphone-viewer-mbtn:hover{background:rgba(255,255,255,.15)}
.myphone-viewer-menu .myphone-viewer-mbtn[data-wide]{grid-column:1 / -1;justify-content:space-between;text-align:left;padding:10px 12px}
.myphone-viewer-menu .myphone-viewer-mbtn[data-wide][data-center]{justify-content:center;text-align:center}
.myphone-viewer-menu .myphone-viewer-mbtn[data-danger]{color:#ff9cb8;background:rgba(255,105,145,.1);border-color:rgba(255,105,145,.18)}
.myphone-viewer-menu .myphone-viewer-mbtn[data-danger]:hover{background:rgba(255,105,145,.18)}
.myphone-viewer-menu .myphone-viewer-mbtn-sub{display:inline-flex;align-items:center;gap:3px;min-width:0;max-width:62%;font-size:12px;font-weight:500;color:rgba(255,255,255,.72)}
.myphone-viewer-menu .myphone-viewer-mbtn-sub>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.myphone-viewer-menu .myphone-viewer-mbtn-sub>svg{flex-shrink:0;opacity:.72}
.myphone-viewer-menu .myphone-sp-viewer{display:flex;flex-direction:column;gap:8px;color:#fff;flex:1 1 auto;min-height:0;overflow:hidden}
.myphone-viewer-menu .myphone-sp-head{display:flex;align-items:center;gap:8px;min-height:36px;flex-shrink:0}
.myphone-viewer-menu .myphone-sp-back{height:34px;min-width:0;padding:0 10px 0 6px;border-radius:10px;background:rgba(255,255,255,.09);display:inline-flex;align-items:center;gap:3px;font-size:12px;font-weight:600}
.myphone-viewer-menu .myphone-sp-title{font-size:14px;font-weight:700;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.myphone-viewer-menu .myphone-sp-roll{height:34px;min-width:0;padding:0 10px;border-radius:10px;background:rgba(124,196,255,.16);border:1px solid rgba(124,196,255,.32);color:#b7e0ff;display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:600;flex-shrink:0}
.myphone-viewer-menu .myphone-sp-roll:hover{background:rgba(124,196,255,.26)}
.myphone-viewer-menu .myphone-sp-random{width:100%;min-width:0;min-height:44px;height:auto;padding:7px 10px;border-radius:11px;background:rgba(255,255,255,.06);border:1px dashed rgba(255,255,255,.2);display:flex;align-items:center;gap:9px;text-align:left;flex-shrink:0}
.myphone-viewer-menu .myphone-sp-random:hover{background:rgba(255,255,255,.12)}
.myphone-viewer-menu .myphone-sp-random.is-on{background:rgba(124,196,255,.18);border-style:solid;border-color:rgba(124,196,255,.48)}
.myphone-viewer-menu .myphone-sp-random-ic{width:28px;height:28px;border-radius:8px;background:rgba(124,196,255,.18);color:#9cd4ff;display:inline-grid;place-items:center;flex-shrink:0}
.myphone-viewer-menu .myphone-sp-pill{width:34px;height:20px;border-radius:999px;background:rgba(255,255,255,.22);padding:2px;box-sizing:border-box;display:inline-flex;align-items:center;flex-shrink:0;transition:background .18s}
.myphone-viewer-menu .myphone-sp-pill i{width:16px;height:16px;border-radius:50%;background:#fff;display:block;transition:transform .18s}
.myphone-viewer-menu .myphone-sp-random.is-on .myphone-sp-pill{background:#5aaeff}
.myphone-viewer-menu .myphone-sp-random.is-on .myphone-sp-pill i{transform:translateX(14px)}
.myphone-viewer-menu .myphone-sp-search{flex-shrink:0}
.myphone-viewer-menu .myphone-sp-search input{width:100%;box-sizing:border-box;height:36px;padding:0 11px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#fff;font:inherit;font-size:13px;outline:none}
.myphone-viewer-menu .myphone-sp-search input::placeholder{color:rgba(255,255,255,.48)}
.myphone-viewer-menu .myphone-sp-search input:focus{border-color:#7cc4ff;background:rgba(255,255,255,.12)}
.myphone-viewer-menu .myphone-sp-list{display:flex;flex-direction:column;gap:5px;flex:1 1 auto;min-height:0;overflow-y:auto;padding-right:2px}
.myphone-viewer-menu .myphone-sp-group{display:flex;flex-direction:column;gap:4px}
.myphone-viewer-menu .myphone-sp-group-head{width:100%;min-height:36px;height:auto;padding:6px 8px;border-radius:10px;background:rgba(255,255,255,.05);display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:rgba(255,255,255,.82);text-align:left}
.myphone-viewer-menu .myphone-sp-chev{display:inline-flex;transition:transform .16s}
.myphone-viewer-menu .myphone-sp-group.is-open .myphone-sp-chev{transform:rotate(90deg)}
.myphone-viewer-menu .myphone-sp-group-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.myphone-viewer-menu .myphone-sp-group-meta{font-size:11px;font-weight:500;color:rgba(255,255,255,.54)}
.myphone-viewer-menu .myphone-sp-group-body{display:flex;flex-direction:column;gap:4px;padding-left:10px}
.myphone-viewer-menu .myphone-sp-row{width:100%;min-width:0;min-height:44px;height:auto;padding:7px 10px;border-radius:11px;background:rgba(255,255,255,.07);border:1px solid transparent;display:flex;align-items:center;gap:9px;text-align:left}
.myphone-viewer-menu .myphone-sp-row:hover{background:rgba(255,255,255,.14)}
.myphone-viewer-menu .myphone-sp-row.is-active{background:rgba(124,196,255,.18);border-color:rgba(124,196,255,.45)}
.myphone-viewer-menu .myphone-sp-thumb{width:30px;height:30px;border-radius:7px;overflow:hidden;flex-shrink:0;background:rgba(255,255,255,.1)}
.myphone-viewer-menu .myphone-sp-thumb img{position:static;width:100%;height:100%;object-fit:cover;display:block;transform:none!important;cursor:pointer}
.myphone-viewer-menu .myphone-sp-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.myphone-viewer-menu .myphone-sp-name{font-size:13px;font-weight:600;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.myphone-viewer-menu .myphone-sp-artist{font-size:11px;font-weight:400;color:rgba(255,255,255,.56);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.myphone-viewer-menu .myphone-sp-mark{flex-shrink:0;display:inline-flex;align-items:center;gap:3px;font-size:11px;font-weight:700;color:#9cd4ff}
.myphone-viewer-menu .myphone-sp-empty{margin:12px 0;text-align:center;font-size:12px;color:rgba(255,255,255,.55)}
.myphone-viewer-menu .myphone-sp-foot{flex-shrink:0;padding-top:6px;border-top:1px solid rgba(255,255,255,.1)}
.myphone-viewer-menu .myphone-sp-redraw{width:100%;min-width:0;max-width:100%;min-height:42px;height:auto;padding:8px 12px;border-radius:12px;background:#5aaeff;color:#081222;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center;overflow:hidden}
.myphone-viewer-menu .myphone-sp-redraw-affix{flex-shrink:0;white-space:nowrap}
.myphone-viewer-menu .myphone-sp-redraw-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.myphone-viewer-menu .myphone-sp-redraw:hover{background:#78beff}
@media(max-width:480px){.myphone-viewer [data-v=full],.myphone-viewer [data-v=in],.myphone-viewer [data-v=out],.myphone-viewer output{display:none}}
@media(max-width:360px){.myphone-viewer-bar button{min-width:34px;padding:0 9px;font-size:13px}}
@media(prefers-reduced-motion:no-preference){.myphone-viewer img[data-animate]{transition:transform .3s cubic-bezier(.22,1,.36,1.08)}}
`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const infoHTML = info => Array.isArray(info)
  ? `<dl>${info.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
  : `<dl><dd>${esc(info)}</dd></dl>`;

/**
 * Opens the viewer.
 * from: the element the picture was shown in (its size and place are where the viewer starts).
 * info: details shown under the 参数 button, as [[label, value]] rows or plain text.
 * caption: words shown over the bottom of the picture (what a chat photo shows); a tap hides them with the bars.
 * gallery: {items: [{src, alt, info, caption}], index, onIndex?(i)} to page through versions with ‹ ›.
 * actions: [{label, danger?, run(index)}] extra buttons; `run` may return a promise; the viewer closes after an
 * action unless it returns false. label: words, or label(index) for words that follow the picture shown (收藏 / 已收藏).
 */
export function openImageViewer({doc = document, src, alt = '', actions = [], moreActions = [], from = null, info = null, gallery = null, caption = '', expand = null}) {
  actions = actions.filter(Boolean);
  const moreSections = [], moreFlat = [];
  for (const entry of moreActions.filter(Boolean)) {
    if (Array.isArray(entry.items)) {
      const items = entry.items.filter(Boolean);
      if (items.length) moreSections.push({group: entry.group || '', items});
    } else {
      if (!moreSections.length || moreSections.at(-1).group) moreSections.push({group: '', items: []});
      moreSections.at(-1).items.push(entry);
    }
  }
  const win = doc.defaultView;
  let style = doc.getElementById(STYLE_ID);
  if (!style) {
    style = doc.createElement('style');
    style.id = STYLE_ID;
    doc.head.append(style);
  }
  if (style.textContent !== CSS) style.textContent = CSS;
  const items = gallery?.items?.length ? gallery.items : [{src, alt, info}];
  let index = gallery?.items?.length ? Math.min(items.length - 1, Math.max(0, gallery.index ?? 0)) : 0;
  const paged = items.length > 1;
  const focus = doc.activeElement;
  const root = doc.createElement('div');
  root.className = 'myphone-viewer';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '查看图片');
  const moreHTML = moreSections.map(sec => {
    const btns = sec.items.map(a => {
      const i = moreFlat.length;
      moreFlat.push(a);
      return `<button type="button" class="myphone-viewer-mbtn" data-more-action="${i}"${a.wide ? ' data-wide' : ''}${a.center ? ' data-center' : ''}${a.danger ? ' data-danger' : ''}></button>`;
    }).join('');
    return `<div class="myphone-viewer-menu-sec">${sec.group ? `<div class="myphone-viewer-menu-head">${esc(sec.group)}</div>` : ''}<div class="myphone-viewer-menu-grid">${btns}</div></div>`;
  }).join('');
  const hasMore = moreFlat.length > 0;
  root.innerHTML = `<img alt="">
    <div class="myphone-viewer-top"><button data-v="info" aria-pressed="false" hidden>参数</button>${paged ? '<span class="myphone-viewer-count" aria-live="polite"></span>' : ''}<button class="myphone-viewer-close" data-v="close" aria-label="关闭">×</button></div>
    <div class="myphone-viewer-info" hidden></div>${hasMore ? `<div class="myphone-viewer-menu" role="menu" aria-label="更多操作" hidden><div class="myphone-viewer-menu-main">${moreHTML}</div><div class="myphone-viewer-menu-sub" hidden></div></div>` : ''}${caption || items.some(item => item.caption) ? '<p class="myphone-viewer-caption"></p>' : ''}
    <div class="myphone-viewer-bar">${paged ? '<button data-v="prev" aria-label="上一个版本">‹</button><button data-v="next" aria-label="下一个版本">›</button>' : ''}<button data-v="out" aria-label="缩小">－</button><output aria-live="polite"></output><button data-v="in" aria-label="放大">＋</button><button data-v="full">实际像素</button>${actions.map((a, i) => `<button data-action="${i}"${a.danger ? ' data-danger' : ''}></button>`).join('')}${hasMore ? '<button data-v="more" aria-haspopup="menu" aria-expanded="false">更多</button>' : ''}</div>`;
  const img = root.querySelector('img'), label = root.querySelector('output'), bar = root.querySelector('.myphone-viewer-bar');
  const panel = root.querySelector('.myphone-viewer-info'), infoButton = root.querySelector('[data-v=info]'), count = root.querySelector('.myphone-viewer-count');
  const menuEl = root.querySelector('.myphone-viewer-menu'), menuMain = root.querySelector('.myphone-viewer-menu-main'), menuSub = root.querySelector('.myphone-viewer-menu-sub'), moreButton = root.querySelector('[data-v=more]');
  // On a phone the zoom buttons are hidden: with nothing else on it, there is no bottom bar.
  const narrow = !!win.matchMedia?.('(max-width:480px)').matches, barKept = paged || actions.length > 0 || hasMore || !narrow;
  bar.hidden = !barKept;
  root.toggleAttribute('data-nobar', !barKept);
  const paintActions = () => {
    actions.forEach((a, i) => { root.querySelector(`[data-action="${i}"]`).textContent = typeof a.label === 'function' ? a.label(index) : a.label; });
    moreFlat.forEach((a, i) => {
      const el = root.querySelector(`[data-more-action="${i}"]`);
      if (!el) return;
      const text = typeof a.label === 'function' ? a.label(index) : a.label;
      const sub = typeof a.sub === 'function' ? a.sub(index) : a.sub;
      if (sub) el.innerHTML = `<span>${esc(text)}</span><span class="myphone-viewer-mbtn-sub"><span>${esc(sub)}</span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></span>`;
      else el.textContent = text;
    });
  };
  paintActions();
  doc.body.append(root);
  let expanded = false;
  if (expand) {
    try { expanded = expand(true) === true; } catch { /* stand-alone or detached phone */ }
    root.toggleAttribute('data-expanded', expanded);
  }

  let s = 1, tx = 0, ty = 0, fit = 1, base = 1, closed = false, opened = false, chrome = true, tapTimer = 0, wheelTimer = 0, pendingZoomRatio = 0;
  let start = expand ? null : from?.getBoundingClientRect?.();
  let nativeFull = false;
  const fullscreenChanged = () => {
    if (doc.fullscreenElement === root) nativeFull = true;
    else if (nativeFull) close();
  };
  if (expand && !doc.fullscreenElement && doc.fullscreenEnabled && typeof root.requestFullscreen === 'function') {
    doc.addEventListener('fullscreenchange', fullscreenChanged);
    // Keep the containing phone expanded when Safari or a host WebView declines native fullscreen.
    try { root.requestFullscreen()?.then(() => {
      if (closed && doc.fullscreenElement === root) doc.exitFullscreen?.()?.catch(() => {});
    }).catch(() => {}); } catch { /* the page-level view is already open */ }
  }
  const first = index;
  const pointers = new Map();
  let gesture = null, lastTap = null;
  // The tavern puts a transform on <html>, which makes a fixed box with only `inset` collapse to 0 height:
  // the box has an explicit viewport size, and the window size is the fallback.
  const size = () => ({w: root.clientWidth || win.innerWidth, h: root.clientHeight || win.innerHeight});
  const nat = () => ({w: img.naturalWidth || 1, h: img.naturalHeight || 1});
  /** The band the picture is centred in: between the bars while they show, the whole screen otherwise. */
  function band() {
    const {h} = size();
    if (!chrome || h < 240) return {top: 0, bottom: h};
    const top = Math.min(h / 4, 64), below = h - (barKept ? Math.min(h / 4, (bar.offsetHeight || 52) + 26) : 12);
    // The details open: the picture sits above them.
    const bottom = panel.hidden || !panel.offsetHeight ? below : Math.max(top + 80, Math.min(below, panel.offsetTop - 10));
    return {top, bottom};
  }

  function clamp() {
    const {w} = size(), {top, bottom} = band(), n = nat(), iw = n.w * s, ih = n.h * s, room = bottom - top;
    tx = iw <= w ? (w - iw) / 2 : Math.min(0, Math.max(w - iw, tx));
    const {h} = size();
    ty = ih <= room ? top + (room - ih) / 2 : ih <= h ? Math.min(h - ih, Math.max(0, ty)) : Math.min(0, Math.max(h - ih, ty));
  }
  function apply(animate = false) {
    clamp();
    img.toggleAttribute('data-animate', animate);
    img.style.transform = `translate(${tx}px,${ty}px) scale(${s})`;
    label.textContent = Math.round(s * 100) + '%';
  }
  /** loose: a pinch or the wheel may go below the screen size for a moment (it springs back); buttons and keys stop there. */
  function zoomAt(next, x, y, animate, loose = false) {
    const max = Math.max(4, fit * 8, base * 8), min = loose ? base * .45 : base;
    next = Math.min(max, Math.max(min, next));
    tx = x - (x - tx) * next / s;
    ty = y - (y - ty) * next / s;
    s = next;
    apply(animate);
  }
  function measure() {
    const {w} = size(), {top, bottom} = band(), n = nat(), room = bottom - top;
    // A hidden viewer (0×0) keeps 100%.
    fit = w > 0 && room > 0 ? Math.min(w / n.w, room / n.h, 1) : 1;
    // Opens as big as the band holds (small pictures grown to it too), so the bars do not cover it.
    base = w > 0 && room > 0 ? Math.min(w / n.w, room / n.h) : fit;
  }
  /** Smaller than the screen and let go: springs back. */
  function settle() { if (s < base * .99) home(true); }
  /** Back to the opening size: the whole band, centred. */
  function home(animate = false) { measure(); s = base; tx = 0; ty = 0; apply(animate); }
  function reset() {
    if (opened) {
      if (pendingZoomRatio > 1.05) {
        const keep = pendingZoomRatio;
        pendingZoomRatio = 0;
        measure();
        s = Math.min(Math.max(4, fit * 8, base * 8), Math.max(base, base * keep));
        apply();
        return;
      }
      pendingZoomRatio = 0;
      home();
      return;
    }
    opened = true;
    measure();
    s = base;
    // Start exactly over the picture on the page, then glide to the centre.
    if (start?.width > 0) { tx = start.left; ty = start.top; img.style.transform = `translate(${tx}px,${ty}px) scale(${start.width / nat().w})`; label.textContent = Math.round(s * 100) + '%'; win.requestAnimationFrame(() => win.requestAnimationFrame(() => { tx = 0; ty = 0; apply(true); })); }
    else apply();
  }
  const center = () => { const {w} = size(), {top, bottom} = band(); return [w / 2, (top + bottom) / 2]; };

  function show(i) {
    pendingZoomRatio = 0;
    index = i;
    paintActions();
    const item = items[index];
    img.alt = item.alt ?? alt;
    const words = root.querySelector('.myphone-viewer-caption');
    if (words) words.textContent = item.caption ?? caption;
    const details = item.info ?? info;
    infoButton.hidden = !details;
    panel.innerHTML = details ? infoHTML(details) : '';
    if (!details) setInfo(false);
    if (count) count.textContent = `${index + 1} / ${items.length}`;
    const prev = root.querySelector('[data-v=prev]'), next = root.querySelector('[data-v=next]');
    if (prev) prev.disabled = index === 0;
    if (next) next.disabled = index === items.length - 1;
    if (img.getAttribute('src') !== item.src) img.src = item.src;
    gallery?.onIndex?.(index);
  }
  img.addEventListener('load', () => reset());
  show(index);
  if (img.complete && img.naturalWidth) reset();

  function close() {
    if (closed) return;
    closed = true;
    win.clearTimeout(tapTimer); win.clearTimeout(wheelTimer);
    doc.removeEventListener('fullscreenchange', fullscreenChanged);
    if (doc.fullscreenElement === root) doc.exitFullscreen?.()?.catch(() => {});
    root.remove();
    if (expanded) try { expand(false); } catch { /* the phone was closed */ }
    win.removeEventListener('resize', onResize);
    doc.removeEventListener('keydown', onKey, true);
    if (focus?.isConnected) focus.focus?.({preventScroll: true});
  }
  function setMenu(open) {
    if (!menuEl) return false;
    if (open) {
      setInfo(false);
      if (menuSub) { menuSub.hidden = true; menuSub.replaceChildren(); }
      if (menuMain) menuMain.hidden = false;
      paintActions();
    } else if (menuSub) {
      menuSub.hidden = true; menuSub.replaceChildren();
      if (menuMain) menuMain.hidden = false;
    }
    menuEl.hidden = !open;
    moreButton?.setAttribute('aria-expanded', String(open));
    root.toggleAttribute('data-menu', open);
    if (open && !chrome) setChrome(true);
    return true;
  }
  function showMenuPanel(el, onFocus = null) {
    if (!menuEl || !menuSub || !menuMain) return;
    setInfo(false);
    menuEl.hidden = false;
    moreButton?.setAttribute('aria-expanded', 'true');
    root.toggleAttribute('data-menu', true);
    if (!chrome) setChrome(true);
    menuMain.hidden = true;
    menuSub.replaceChildren(el);
    menuSub.hidden = false;
    onFocus?.();
  }
  function backToMenuMain() {
    if (!menuSub || !menuMain) return;
    menuSub.hidden = true;
    menuSub.replaceChildren();
    menuMain.hidden = false;
    paintActions();
  }
  /** The details (参数) open or shut; the picture makes room for them. false when there are none. */
  function setInfo(open) {
    if (open && !panel.innerHTML) return false;
    if (open && menuEl && !menuEl.hidden) setMenu(false);
    panel.hidden = !open;
    infoButton.setAttribute('aria-pressed', String(open));
    root.toggleAttribute('data-info', open);
    if (open && !chrome) setChrome(true);
    else if (opened && s <= Math.max(base, fit) * 1.01) home(true);
    return true;
  }
  /** A finger pulling the picture (not zoomed in): down, it shrinks and the dark goes; up, or down to hide the details, it only gives a little. */
  function pull(dx, dy) {
    const {h} = size(), n = nat();
    img.removeAttribute('data-animate');
    root.toggleAttribute('data-pulling', true);
    if (dy > 0 && panel.hidden) {
      const k = Math.max(.55, 1 - dy / (h * 1.4)), iw = n.w * s, ih = n.h * s;
      img.style.transform = `translate(${tx + iw * (1 - k) / 2 + dx}px,${ty + ih * (1 - k) / 2 + dy}px) scale(${s * k})`;
      root.style.backgroundColor = `rgba(8,10,20,${(.94 * Math.max(0, 1 - dy / (h * .5))).toFixed(3)})`;
    } else img.style.transform = `translate(${tx}px,${ty + dy * .3}px) scale(${s})`;
  }
  function unpull() { root.removeAttribute('data-pulling'); root.style.backgroundColor = ''; }
  /** Swiped down: the picture goes back where it was on the page (or drops away), then the viewer closes. */
  function dismiss() {
    const back = index === first && from?.isConnected ? from.getBoundingClientRect() : null;
    if (win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) { close(); return; }
    root.toggleAttribute('data-leaving', true);
    root.removeAttribute('data-pulling');
    root.style.backgroundColor = 'rgba(8,10,20,0)';
    if (back?.width > 0) img.style.transform = `translate(${back.left}px,${back.top}px) scale(${back.width / nat().w})`;
    else { img.style.transform = `translate(${tx}px,${ty + size().h * .4}px) scale(${s * .7})`; img.style.opacity = '0'; }
    win.setTimeout(close, 280);
  }
  function setChrome(on) {
    chrome = on;
    root.dataset.chrome = on ? 'on' : 'off';
    if (s <= Math.max(base, fit) * 1.01) home(true); else apply(true);
  }
  const onResize = () => home();
  const onKey = e => {
    const typing = !!e.target?.closest?.('input,textarea,select,[contenteditable]');
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (menuEl && !menuEl.hidden) {
        if (menuSub && !menuSub.hidden) backToMenuMain();
        else { setMenu(false); moreButton?.focus({preventScroll: true}); }
        return;
      }
      close();
      return;
    }
    if (typing) return;
    if (e.key === '+' || e.key === '=') zoomAt(s * 1.25, ...center(), true);
    else if (e.key === '-') zoomAt(s / 1.25, ...center(), true);
    else if (paged && e.key === 'ArrowLeft' && index > 0) { start = null; show(index - 1); }
    else if (paged && e.key === 'ArrowRight' && index < items.length - 1) { start = null; show(index + 1); }
  };
  win.addEventListener('resize', onResize);
  doc.addEventListener('keydown', onKey, true);

  const onChrome = e => e.target.closest('.myphone-viewer-top,.myphone-viewer-bar,.myphone-viewer-info,.myphone-viewer-menu,.myphone-viewer-caption');
  root.addEventListener('wheel', e => {
    if (onChrome(e)) return;
    e.preventDefault();
    const r = root.getBoundingClientRect();
    zoomAt(s * Math.exp(-e.deltaY * .0015), e.clientX - r.left, e.clientY - r.top, false, true);
    win.clearTimeout(wheelTimer);
    wheelTimer = win.setTimeout(settle, 220);
  }, {passive: false});
  root.addEventListener('pointerdown', e => {
    if (onChrome(e)) return;
    if (menuEl && !menuEl.hidden) { setMenu(false); return; }
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: Date.now()});
    // A second finger: a pinch, not a pull.
    if (pointers.size > 1) { for (const q of pointers.values()) q.axis = 'free'; if (root.hasAttribute('data-pulling')) { unpull(); apply(); } }
    try { root.setPointerCapture?.(e.pointerId); } catch { /* a pointer the browser no longer tracks */ }
    root.toggleAttribute('data-dragging', true);
    gesture = null;
  });
  root.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const r = root.getBoundingClientRect();
    if (pointers.size === 1) {
      const dx = e.clientX - p.x0, dy = e.clientY - p.y0;
      // Not zoomed in, a mostly-up-or-down move pulls the picture (to put it away, or for its details).
      if (!p.axis && Math.hypot(dx, dy) > 10) p.axis = s <= Math.max(base, fit) * 1.05 && Math.abs(dy) > Math.abs(dx) * 1.2 ? 'y' : 'free';
      if (p.axis === 'y') { p.moved = true; pull(dx, dy); return; }
      tx += e.clientX - p.x; ty += e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 10) p.moved = true;
      apply();
      return;
    }
    p.x = e.clientX; p.y = e.clientY;
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
    if (gesture) {
      tx += mx - gesture.mx; ty += my - gesture.my;
      zoomAt(s * dist / gesture.dist, mx, my, false, true);
    }
    gesture = {dist, mx, my};
    lastTap = null;
  });
  const end = e => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const tap = pointers.size === 1 && gesture === null && !p.moved, pinched = pointers.size >= 2;
    pointers.delete(e.pointerId);
    gesture = null;
    if (!pointers.size) root.removeAttribute('data-dragging');
    // A pinch let go below the screen size: back to it, like a phone's album.
    if (pinched) { settle(); return; }
    if (p.axis === 'y') {
      const dy = e.clientY - p.y0, fast = Math.abs(dy) / Math.max(1, Date.now() - p.t0) > .5;
      const far = e.type === 'pointerup' && (Math.abs(dy) > 110 || (fast && Math.abs(dy) > 40));
      if (far && dy > 0 && panel.hidden) { dismiss(); return; }
      unpull();
      if (!(far && setInfo(dy < 0))) apply(true);
      return;
    }
    // Several pictures, not zoomed in: a swipe sideways is the one before or after.
    if (paged && e.type === 'pointerup' && p.moved && !pointers.size && s <= Math.max(base, fit) * 1.05) {
      const dx = e.clientX - p.x0, dy = e.clientY - p.y0;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        const next = index + (dx < 0 ? 1 : -1);
        if (next >= 0 && next < items.length) { start = null; show(next); } else home(true);
        return;
      }
    }
    if (e.type !== 'pointerup' || !tap) return;
    const r = root.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, now = Date.now();
    if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      lastTap = null;
      win.clearTimeout(tapTimer);
      if (s > base * 1.05) home(true); else zoomAt(base * 2.5, x, y, true);
    } else {
      lastTap = {t: now, x: e.clientX, y: e.clientY};
      // A single tap (no second tap follows) hides or shows the bars.
      win.clearTimeout(tapTimer);
      tapTimer = win.setTimeout(() => { if (lastTap?.t === now) setChrome(!chrome); }, 330);
    }
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  root.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const v = b.dataset.v;
    if (v === 'close') close();
    else if (v === 'info') setInfo(panel.hidden);
    else if (v === 'more') setMenu(menuEl?.hidden !== false);
    else if (v === 'prev' && index > 0) { start = null; show(index - 1); }
    else if (v === 'next' && index < items.length - 1) { start = null; show(index + 1); }
    else if (v === 'in') zoomAt(s * 1.5, ...center(), true);
    else if (v === 'out') zoomAt(s / 1.5, ...center(), true);
    else if (v === 'full') zoomAt(1, ...center(), true);
    else if (b.dataset.action !== undefined) {
      if (menuEl && !menuEl.hidden) setMenu(false);
      const result = await actions[Number(b.dataset.action)].run(index);
      if (result !== false) close(); else paintActions();
    } else if (b.dataset.moreAction !== undefined) {
      const action = moreFlat[Number(b.dataset.moreAction)];
      let openedSub = false;
      const ctx = {
        showPanel: (el, onFocus) => { openedSub = true; showMenuPanel(el, onFocus); },
        back: () => backToMenuMain(),
        closeMenu: () => setMenu(false),
        close,
        paintActions,
      };
      const result = await action.run(index, ctx);
      if (openedSub) return;
      if (result !== false) close();
      else { setMenu(false); paintActions(); }
    }
  });
  function setSrc(i, nextSrc) {
    if (closed || !nextSrc || !items[i]) return;
    items[i].src = nextSrc;
    if (i === index && img.getAttribute('src') !== nextSrc) {
      pendingZoomRatio = opened && base > 0 ? s / base : 0;
      img.src = nextSrc;
    }
  }
  root.dataset.chrome = 'on';
  root.querySelector('[data-v=close]').focus({preventScroll: true});
  return {close, setSrc, get scale() { return s; }, get index() { return index; }};
}
