// 逐项自测：静态断言 + 纯逻辑模拟（DOM/Tauri 真机项在汇报中标注层级）
import assert from "node:assert";
import { existsSync, readFileSync } from "node:fs";
const root = new URL("..", import.meta.url).pathname;
const app = readFileSync(root+"src/app.js","utf8");
const css = readFileSync(root+"src/styles.css","utf8");
const html = readFileSync(root+"src/index.html","utf8");
const core = readFileSync(root+"crates/core/src/lib.rs","utf8");
let n=0; const ok=(name,cond)=>{assert.ok(cond,name);console.log("PASS",name);n++;};
// 1 每种卡可创建（类型齐全+后端白名单）
for (const k of ["apps","link","folder","note","countdown","clock","weather","snippet","todo"]) {
  ok(`创建卡类型 ${k}`, html.includes(`value="${k}"`) && core.includes(`"${k}"`));
}
// 2 跨栏拖拽
ok("跨栏拖拽逻辑", app.includes("跨栏") && app.includes("set_custom_card_col"));
// 3 删卡不报错（先加载布局再渲染+清理残留）
ok("删卡修复顺序", app.includes('homeLayout = null; await loadHomeLayout(); renderHomeCards()'));
// 4 文本卡编辑
ok("文本卡编辑入口", app.includes("data-edit-card") && app.includes("update_custom_card"));
// 5 时钟默认上海/切城市（逻辑：时区换算真实不同）
ok("时钟默认上海", app.includes('"上海","Asia/Shanghai"'));
const fmt=(tz)=>new Intl.DateTimeFormat("en-GB",{timeZone:tz,hour:"2-digit",hour12:false}).format(new Date("2026-12-25T00:00:00Z"));
ok("时钟切城市时间不同", fmt("Asia/Shanghai")==="08" && fmt("America/New_York")==="19");
// 6 倒计时默认值 +7 天
ok("倒计时默认7天后", app.includes("addDays(today(),7)"));
// 7 日历每日任务数+文字可见
ok("日历统计后端", core.includes("calendar_stats") && app.includes("n-created"));
ok("日历文字非白色", /\.cal-cell \{ color:#1c2739/.test(css));
// 8 背景图插入/移除
ok("背景图插入", html.includes('id="bg-file"') && app.includes("createImageBitmap") && app.includes("BG_MAX_EDGE = 2560"));
ok("背景图移除恢复默认", app.includes("bg-remove") && app.includes("已恢复默认背景"));
ok("背景下卡片毛玻璃加深", css.includes("body.has-bg .card"));
// 背景缩放数学
const bgSrc = app.slice(app.indexOf("const BG_MAX_EDGE"), app.indexOf("async function handleBgFile"));
const { BG_MAX_EDGE, BG_QUALITY, BG_MAX_DATAURL, bgScale } =
  new Function(bgSrc + "; return { BG_MAX_EDGE, BG_QUALITY, BG_MAX_DATAURL, bgScale };")();
ok("背景最长边2560质量0.92", BG_MAX_EDGE === 2560 && BG_QUALITY === 0.92 && BG_MAX_DATAURL === 4500000);
ok("背景缩放 4000x3000→2560", Math.round(4000*bgScale(4000,3000,BG_MAX_EDGE))===2560);
ok("背景小图不放大", bgScale(800,600,BG_MAX_EDGE)===1);
ok("背景遮罩降到.18", app.includes("rgba(232,242,253,.18)") && !app.includes("rgba(232,242,253,.45)"));
ok("背景超限自适应降质", app.includes("[BG_QUALITY, 0.88, 0.84, 0.8]") && app.includes("已自适应压缩"));
// 9 快捷入口添加/打开
ok("快捷入口添加软件", app.includes("list_installed_apps") && app.includes("add_shortcut"));
ok("快捷入口点击打开", app.includes("open_shortcut"));
// 10 底部设置已删 / 11 常用工具已删
ok("底部设置栏已删", !html.includes("bottom-bar") && !html.includes("settings-btn"));
ok("常用工具已删", !app.includes("common-tools") && !app.includes("常用工具"));
// 对比度：浅色按钮类不得继承白字（cal-cell/tile/link-card-btn 均有深色 color）
for (const sel of [".tile {",".link-card-btn",".cal-cell {"]) {
  const i=css.indexOf(sel); ok(`对比度 ${sel}`, /color:\s*#[0-9a-f]{6}/.test(css.slice(i,i+300)));
}

// 12 编辑文本卡保存不误报：编辑时 kind 下拉 disabled，FormData 不含 disabled 控件，
// 提交必须从元素读 kind，否则 payload 为空触发后端「文本不能为空」
ok("编辑提交从元素读kind", app.includes('const kind = $("#card-kind").value; // 编辑时') && !app.includes('const kind = fd.get("kind")'));
ok("编辑文本payload取text字段", app.includes('kind === "note" || kind === "snippet") payload = { text: String(fd.get("text")) }'));
// 13 编辑/创建按钮文字
ok("创建按钮文字", html.includes('id="card-submit">创建</button>') && app.includes('$("#card-submit").textContent = tr("创建")'));
ok("编辑按钮文字保存", app.includes('$("#card-submit").textContent = tr("保存")'));
// 14 URL 协议默认 https、可切 http、编辑回填（抽取纯函数实测）
ok("URL协议下拉默认https", app.includes('<option value="https" selected>https://</option>') && app.includes('<option value="http">http://</option>'));
const fnSrc = app.slice(app.indexOf("function splitCardUrl"), app.indexOf("function refreshCardFields"));
const { splitCardUrl, buildCardUrl } = new Function(fnSrc + "; return { splitCardUrl, buildCardUrl };")();
ok("URL默认拼接https", buildCardUrl("https", "example.com") === "https://example.com");
ok("URL切换http拼接", buildCardUrl("http", "example.com/a") === "http://example.com/a");
ok("URL粘贴完整地址不重复协议", buildCardUrl("https", "https://example.com") === "https://example.com");
ok("URL编辑回填https", JSON.stringify(splitCardUrl("https://example.com/x")) === JSON.stringify({protocol:"https",address:"example.com/x"}));
ok("URL编辑回填http", JSON.stringify(splitCardUrl("http://example.com")) === JSON.stringify({protocol:"http",address:"example.com"}));
ok("后端保留http/https校验", core.includes('u.starts_with("https://")||u.starts_with("http://")'));

// 15 换背景入口：首页按钮+设置页更换，替换旧图/移除恢复/同图重选
ok("首页换背景按钮", html.includes('id="bg-change-btn"') && html.includes('id="bg-file-home"'));
ok("设置页更换图片", html.includes("更换图片") && html.includes('id="bg-file"'));
ok("换背景直接替换并预览", app.includes("handleBgFile") && app.includes("直接替换旧图并预览"));
ok("同图可重选", app.includes('e.target.value = ""; // 清空以便再次选同一张图'));
// 背景图自动缩进居中：逐项设置 cover/center，不用多层简写（WKWebView 解析不可靠）
ok("背景cover居中逐项设置", app.includes('body.style.backgroundSize = "cover, cover"')
  && app.includes('body.style.backgroundPosition = "center center, center center"')
  && !app.includes("center/cover fixed"));
ok("背景CSS兜底cover居中", /body\.has-bg \{ background-size:cover; background-position:center/.test(css));
ok("背景EXIF方向解码", app.includes('imageOrientation: "from-image"'));
ok("背景预览缩进居中", css.includes("object-fit:cover") && css.includes("margin:10px auto 0"));
// 16 卡片透明度：全局+每卡，纯函数实测钳制/清洗
const styleSrc = app.slice(app.indexOf("function clampOpacity"), app.indexOf("async function loadCardStyle"));
const { clampOpacity, blurForOpacity, sanitizeCardStyle } = new Function(styleSrc + "; return { clampOpacity, blurForOpacity, sanitizeCardStyle };")();
ok("透明度钳制下限10", clampOpacity(5, 85) === 10 && clampOpacity(10, 85) === 10);
ok("透明度钳制上限100", clampOpacity(150, 85) === 100);
ok("透明度非法回默认", clampOpacity("x", 85) === 85);
const cleaned = sanitizeCardStyle({ globalOpacity: 70, cards: {
  tasks: { opacity: 55, size: "l" }, bad: { opacity: 999, size: "xl" }, empty: {} } });
ok("外观清洗全局", cleaned.globalOpacity === 70);
ok("外观清洗每卡且旧size忽略", cleaned.cards.tasks.opacity === 55 && !("size" in cleaned.cards.tasks));
ok("外观清洗非法尺寸剔除/透明度钳制", cleaned.cards.bad.opacity === 100 && !("size" in cleaned.cards.bad));
ok("外观空条目剔除", !("empty" in cleaned.cards));
ok("全局透明度滑杆", html.includes('id="global-opacity"') && app.includes("applyGlobalOpacity"));
ok("每卡外观按钮", app.includes("data-appearance") && html.includes('id="appearance-dialog"'));
ok("编辑卡透明度滑杆", html.includes('id="card-opacity"') && app.includes("cardStyle.cards[\"custom-\" + styleCardId]"));
ok("透明度只改底色alpha", css.includes("rgba(255,255,255,var(--card-alpha") && !/\.home-card \{[^}]*opacity:/.test(css));
ok("外观持久化", app.includes('"card_style_v1"') && app.includes("saveCardStyle"));
// 17 卡片大小功能已删除：无大小选择、无 size- 类应用/CSS，统一默认尺寸
ok("大小选择已移除", !html.includes("card-size") && !html.includes("appearance-size") && !html.includes("卡片大小"));
ok("size类应用已移除", !app.includes("size-s") && !app.includes("size-m") && !app.includes("size-l"));
ok("size样式已移除", !css.includes(".size-s") && !css.includes(".size-m") && !css.includes(".size-l"));
ok("透明度滑杆0..90越大越透明", (html.match(/min="0" max="90"/g) || []).length >= 3 && html.includes("越大越透明"));
ok("透明度联动模糊", blurForOpacity(100) === 8 && blurForOpacity(10) === 1
  && css.includes("blur(var(--card-blur,8px))") && app.includes("--card-blur"));
ok("卡内表面随透明度", css.includes("calc(var(--card-alpha,.85)*.8)"));
ok("个人信息卡可调外观", html.includes('data-appearance="profile"'));


// 18 拖拽卡住修复：DOM 模拟（捕获抛错=旧 bug 条件，window 监听兜底）
ok("拖拽监听挂window", app.includes('window.addEventListener("pointerup", onUp, true)') && app.includes('window.addEventListener("pointermove", onMove, true)'));
ok("拖拽Esc/blur/cancel兜底", app.includes('ev.key === "Escape"') && app.includes('window.addEventListener("blur", onBlur)') && app.includes('"pointercancel", onCancel'));
ok("拖拽中重渲染延后", app.includes("if (activeDrag) { pendingRenderHome = true; return; }"));
{
  class FakeEl {
    constructor(tag="div"){ this.tagName=tag; this.children=[]; this.parent=null; this.style={}; this.dataset={};
      this._cls=new Set(); this._listeners={}; this.rect={left:0,top:0,right:100,bottom:50,width:100,height:50};
      const s=this._cls; this.classList={add:(c)=>s.add(c),remove:(c)=>s.delete(c),contains:(c)=>s.has(c)}; }
    set className(v){ this._cls.clear(); v.split(/\s+/).filter(Boolean).forEach(c=>this._cls.add(c)); }
    get className(){ return [...this._cls].join(" "); }
    get isConnected(){ let n=this; while(n.parent) n=n.parent; return !!n.isRoot; }
    get nextElementSibling(){ if(!this.parent) return null; const i=this.parent.children.indexOf(this); return this.parent.children[i+1]||null; }
    get parentElement(){ return this.parent; }
    detach(){ if(this.parent){ const i=this.parent.children.indexOf(this); if(i>=0)this.parent.children.splice(i,1); this.parent=null; } }
    appendChild(c){ c.detach(); c.parent=this; this.children.push(c); return c; }
    insertBefore(c,ref){ c.detach(); const i=ref?this.children.indexOf(ref):-1; c.parent=this;
      if(i<0)this.children.push(c); else this.children.splice(i,0,c); return c; }
    after(c){ const i=this.parent.children.indexOf(this); c.detach(); c.parent=this.parent; this.parent.children.splice(i+1,0,c); }
    replaceWith(c){ const p=this.parent,i=p.children.indexOf(this); c.detach(); c.parent=p; p.children[i]=c; this.parent=null; }
    remove(){ this.detach(); }
    closest(sel){ const cls=sel.slice(1); let n=this; while(n){ if(n._cls&&n._cls.has(cls)) return n; n=n.parent; } return null; }
    querySelectorAll(sel){ if(sel.includes(".home-card")) return this.children.filter(c=>c._cls.has("home-card")&&!c._cls.has("dragging")&&!c._cls.has("drag-placeholder")); return []; }
    getBoundingClientRect(){ return this.rect; }
    addEventListener(t,f){ (this._listeners[t]??=[]).push(f); }
    setPointerCapture(){ throw new Error("capture unavailable"); } // 旧 bug 条件
  }
  const dragSrc = app.slice(app.indexOf("// Pointer 拖拽"), app.indexOf("let clockTimers"));
  function scenario(){
    const body=new FakeEl("body"); body.isRoot=true;
    const cols={}; const cards={};
    for(const [name,x] of [["left",0],["mid",200],["right",500]]){
      const col=new FakeEl(); col.className="col-cards"; col.dataset.col=name;
      col.rect={left:x,top:0,right:x+180,bottom:600,width:180,height:600}; body.appendChild(col); cols[name]=col;
    }
    for(const [id,col,top] of [["a","left",0],["tasks","mid",0],["b","mid",200],["c","right",0]]){
      const el=new FakeEl("article"); el.className="card home-card"; el.dataset.cardId=id;
      el.rect={left:cols[col].rect.left,top,right:cols[col].rect.left+180,bottom:top+100,width:180,height:100};
      cols[col].appendChild(el); cards[id]=el;
    }
    const win={_l:{},addEventListener(t,f){(this._l[t]??=[]).push(f);},
      removeEventListener(t,f){this._l[t]=(this._l[t]||[]).filter(x=>x!==f);},
      fire(t,ev){[...(this._l[t]||[])].forEach(f=>f(ev));}};
    const doc={body,createElement:(t)=>new FakeEl(t),
      querySelectorAll:(sel)=>sel===".col-cards"?Object.values(cols):[]};
    const homeLayout={left:["a"],mid:["tasks","b"],right:["c"]};
    let saves=0;
    const attach=new Function("document","window","homeLayout","saveHomeLayout","customCards","invoke","renderHomeCards","loadHome",
      dragSrc+"; return attachPointerDrag;")(doc,win,homeLayout,()=>{saves++;},[],async()=>{},()=>{},()=>{});
    attach(cards.tasks,"tasks");
    const down={button:0,pointerType:"mouse",pointerId:1,clientX:250,clientY:50,target:{closest:()=>null}};
    cards.tasks._listeners.pointerdown.forEach(f=>f(down));
    const move=(x,y)=>win.fire("pointermove",{pointerId:1,clientX:x,clientY:y,preventDefault(){}});
    return {body,cols,cards,win,move,homeLayout,saves:()=>saves};
  }
  const clean=(s)=>!s.cards.tasks._cls.has("dragging") && !s.body._cls.has("card-dragging")
    && Object.values(s.cols).every(c=>c.children.every(x=>!x._cls.has("drag-placeholder")));
  { const s=scenario(); s.move(560,50); // 拖到右栏
    s.win.fire("pointerup",{pointerId:1,clientX:560,clientY:50});
    ok("拖拽正常跨栏落位+清理", clean(s) && s.cards.tasks.parent===s.cols.right && s.homeLayout.right.includes("tasks") && s.saves()===1); }
  { const s=scenario(); s.move(2000,50); // 栏外/窗外松手
    s.win.fire("pointerup",{pointerId:1,clientX:2000,clientY:50});
    ok("拖到栏外松手不卡住", clean(s) && s.cards.tasks.parent===s.cols.right); }
  for(const [name,end] of [["pointercancel",(s)=>s.win.fire("pointercancel",{pointerId:1})],
      ["Esc取消",(s)=>s.win.fire("keydown",{key:"Escape",preventDefault(){}})],
      ["窗口blur",(s)=>s.win.fire("blur",{})]]){
    const s=scenario(); s.move(560,300); end(s);
    ok(`拖拽${name}复位清理`, clean(s) && s.cards.tasks.parent===s.cols.mid && s.cols.mid.children[0]===s.cards.tasks);
  }
}
// 19 URL 多链接列表：旧卡迁移/多条保留/删光不回退/域名提取（纯函数实测）+ UI 入口齐全
const linkSrc = app.slice(app.indexOf("function linkDomain"), app.indexOf("function renderLinkCard"));
const { linkDomain, normalizeLinkItems, linkPayload } =
  new Function(linkSrc + "; return { linkDomain, normalizeLinkItems, linkPayload };")();
ok("旧单条URL卡迁移为第一条",
  JSON.stringify(normalizeLinkItems({ url: "https://example.com/a" })) ===
  JSON.stringify([{ name: "", url: "https://example.com/a" }]));
ok("多链接命名与顺序保留",
  JSON.stringify(normalizeLinkItems({ links: [
    { name: "文档", url: "https://example.com" }, { name: "博客", url: "http://blog.example.org" }] })) ===
  JSON.stringify([{ name: "文档", url: "https://example.com" }, { name: "博客", url: "http://blog.example.org" }]));
ok("删光链接不回退旧url", normalizeLinkItems({ links: [], url: "https://example.com" }).length === 0);
ok("坏链接条目被过滤", normalizeLinkItems({ links: [{ name: "x", url: "javascript:alert(1)" }] }).length === 0);
ok("域名提取", linkDomain("https://sub.example.com/path?q=1") === "sub.example.com");
ok("payload保留第一条兼容旧版",
  linkPayload([{ name: "a", url: "https://example.com" }]).url === "https://example.com");
for (const marker of ["data-link-add", "data-link-edit", "data-link-del", "data-link-up", "data-link-down", "data-open-link", "添加链接"])
  ok(`URL列表入口 ${marker}`, app.includes(marker));
ok("URL行名称域名截断不撑破", css.includes(".link-name") && css.includes("text-overflow:ellipsis"));
ok("后端多链接校验", core.includes('"links"') && core.includes("链接数量不能超过 50 条"));
ok("编辑卡片保留其余链接", app.includes("normalizeLinkItems(parsePayload(customCards.find"));

// 20 方案 A 一卡双区 + 去周报改区间记录
ok("无周报入口/页面", !app.includes("weekly") && !html.includes("weekly") && !html.includes("本周周报"));
ok("无周五自动跳转", !app.includes("isFriday") && app.includes('showView("home")'));
ok("后端无周报API", !core.includes("weekly_report") && core.includes("range_report"));
ok("今日卡已删改本周任务列表", !app.includes('data-zone="recorded"') && !app.includes('title: "今日"')
  && app.includes('"tasks": { title: "本周任务列表"') && app.includes('data-zone="week-pending"')
  && app.includes('data-zone="week-done"'));
ok("完成直达无工时表单", !app.includes("complete-form") && !app.includes("完成并记录")
  && !app.includes("只完成不记录") && app.includes("withRecord: true"));
ok("已记录区随今日卡移除", !app.includes("today_recorded_collapsed") && !app.includes("今日已记录"));
ok("区间页UI齐全", html.includes('id="view-range"') && html.includes('data-range-preset="week"')
  && html.includes('id="range-status"') && html.includes('id="range-project"')
  && html.includes('id="range-copy"') && html.includes('id="range-export"'));
ok("后端状态映射与幂等键", core.includes("idx_records_task_id") && core.includes("ON CONFLICT(task_id)")
  && core.includes("done_at") && core.includes("list_projects"));
// 布局迁移纯函数：旧布局含 today 卡被移除，tasks 位置保留，自定义卡不丢
const layoutSrc = app.slice(app.indexOf("function mergeHomeLayout"), app.indexOf("async function loadHomeLayout"));
const { mergeHomeLayout } = new Function(layoutSrc + "; return { mergeHomeLayout };")();
const cols = { left: ["quick-actions", "storage"], mid: ["tasks", "calendar", "recent"], right: ["weather", "quick-entry"] };
const migrated = mergeHomeLayout(
  { left: ["storage", "quick-actions"], mid: ["calendar", "tasks", "today", "recent", "custom-7"], right: ["quick-entry", "weather"] },
  cols, [{ id: 7, col: "mid" }]);
ok("旧布局today卡移除", !Object.values(migrated).flat().includes("today"));
ok("旧布局tasks位置保留改名本周", migrated.mid.indexOf("tasks") === 1 && migrated.mid.includes("custom-7") && app.includes("本周任务列表"));
ok("布局迁移补齐缺失卡", JSON.stringify(mergeHomeLayout({}, cols, []).mid) === JSON.stringify(cols.mid));
// 快捷区间纯函数（含跨月/周日边界）
const rangeSrc = app.slice(app.indexOf("function rangePreset"), app.indexOf("let rangeMarkdown"));
const pad2 = (n) => String(n).padStart(2, "0");
const fmt2 = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const addDays2 = (dateStr, n) => { const d = new Date(dateStr + "T00:00:00"); d.setDate(d.getDate() + n); return fmt2(d); };
const { rangePreset } = new Function("addDays", "pad", "fmt", rangeSrc + "; return { rangePreset };")(addDays2, pad2, fmt2);
ok("区间预设今天", JSON.stringify(rangePreset("today", "2026-12-25")) === JSON.stringify({ start: "2026-12-25", end: "2026-12-25" }));
ok("区间预设本周(周五)", JSON.stringify(rangePreset("week", "2026-12-25")) === JSON.stringify({ start: "2026-12-21", end: "2026-12-27" }));
ok("区间预设本周(周日)", JSON.stringify(rangePreset("week", "2026-12-27")) === JSON.stringify({ start: "2026-12-21", end: "2026-12-27" }));
ok("区间预设本月", JSON.stringify(rangePreset("month", "2026-12-25")) === JSON.stringify({ start: "2026-12-01", end: "2026-12-31" }));
ok("区间预设二月闰年", rangePreset("month", "2024-02-10").end === "2024-02-29");

// 20 多城市天气：迁移/增删/去重/上限纯函数实测 + 设置入口
const wSrc = app.slice(app.indexOf("const WEATHER_CITIES_MAX"), app.indexOf("let weatherCities"));
const { sanitizeWeatherCities, addWeatherCity, removeWeatherCity } =
  new Function(wSrc + "; return { sanitizeWeatherCities, addWeatherCity, removeWeatherCity };")();
ok("旧单城市迁移为第一项", JSON.stringify(sanitizeWeatherCities(null, {name:"北京",lat:39.9042,lon:116.4074}))
  === JSON.stringify([{name:"北京",lat:39.9042,lon:116.4074}]));
ok("多城市清洗去重剔非法", sanitizeWeatherCities([
  {name:"上海",lat:31.2304,lon:121.4737},{name:"上海",lat:31.2304,lon:121.4737},
  {name:"坏",lat:999,lon:0},{name:"",lat:1,lon:1}]).length === 1);
let wl = sanitizeWeatherCities(null, {name:"上海",lat:31.2304,lon:121.4737});
wl = addWeatherCity(wl, {name:"北京",lat:39.9042,lon:116.4074}).list;
ok("添加城市", wl.length === 2 && wl[1].name === "北京");
ok("重复添加拒绝", addWeatherCity(wl, {name:"北京",lat:39.9042,lon:116.4074}).error !== "");
ok("删除城市", removeWeatherCity(wl, 0).length === 1 && removeWeatherCity(wl, 0)[0].name === "北京");
ok("删光不回退旧城市", sanitizeWeatherCities([]).length === 0);
ok("多城市设置入口", html.includes('id="weather-city-list"') && html.includes('id="weather-search"')
  && app.includes("weather_cities_v1") && app.includes("geocoding-api.open-meteo.com"));
ok("天气卡多城市展示", app.includes("weather-cities") && app.includes("weather_cache_v2"));


// 21 六项：透明度方向/预览、本周边界、任务关联、日历收紧
const opSrc = app.slice(app.indexOf("function clampOpacity"), app.indexOf("function sanitizeCardStyle"));
const { transparencyOf, opacityOfTransparency } =
  new Function(opSrc + "; return { transparencyOf, opacityOfTransparency };")();
ok("透明度滑杆方向:0=不透明", opacityOfTransparency(0) === 100 && transparencyOf(100) === 0);
ok("透明度滑杆方向:90=最透明", opacityOfTransparency(90) === 10 && transparencyOf(10) === 90);
ok("透明度默认15对应旧85", opacityOfTransparency(15) === 85 && transparencyOf(85) === 15);
ok("透明度预览样卡三处", ["global-opacity-preview","appearance-preview","card-opacity-preview"]
  .every((id) => html.includes(id) && app.includes(id)));
ok("预览alpha变量链", css.includes("rgba(255,255,255,var(--preview-alpha") && app.includes("paintOpacityPreview"));
ok("内层表面随透明度(输入框)", css.includes("input, select") && css.includes("calc(var(--card-alpha,.85)*.95)"));
ok("外观弹窗遮罩不糊预览", css.includes("#appearance-dialog::backdrop { background:rgba(30,58,138,.14); }"));
ok("保存失败有提示", app.includes("保存失败（重启后恢复）"));
const weekSrc = app.slice(app.indexOf("function weekRangeOf"), app.indexOf("// ---------- 任务可选关联"));
const { weekRangeOf, splitWeekTasks } =
  new Function("addDays", weekSrc + "; return { weekRangeOf, splitWeekTasks };")(addDays2);
ok("周范围周一视角", JSON.stringify(weekRangeOf("2026-12-21")) === JSON.stringify({start:"2026-12-21",end:"2026-12-27"}));
ok("周范围周日视角", JSON.stringify(weekRangeOf("2026-12-27")) === JSON.stringify({start:"2026-12-21",end:"2026-12-27"}));
ok("周范围跨年", JSON.stringify(weekRangeOf("2027-01-01")) === JSON.stringify({start:"2026-12-28",end:"2027-01-03"}));
const wt = [
  {id:1,title:"上周遗留",due_date:"2026-12-20",done:false},
  {id:2,title:"周一",due_date:"2026-12-21",done:false},
  {id:3,title:"周日已完成",due_date:"2026-12-27",done:true},
  {id:4,title:"下周",due_date:"2026-12-28",done:false},
  {id:5,title:"无日期",due_date:null,done:false},
  {id:6,title:"周三",due_date:"2026-12-23",done:false},
  {id:7,title:"周二已完成",due_date:"2026-12-22",done:true},
];
const wk = splitWeekTasks(wt, "2026-12-25");
ok("本周待完成分列排序", JSON.stringify(wk.pending.map(t=>t.title)) === JSON.stringify(["周一","周三"]));
ok("本周已完成分列排序", JSON.stringify(wk.done.map(t=>t.title)) === JSON.stringify(["周二已完成","周日已完成"]));
ok("下周任务本周不显示", !splitWeekTasks(wt,"2026-12-25").pending.some(t=>t.id===4));
ok("下周一自动出现", splitWeekTasks(wt,"2026-12-28").pending.some(t=>t.id===4));
ok("上周遗留不滚入", !wk.pending.some(t=>t.id===1));
ok("无日期不进本周", !wk.pending.some(t=>t.id===5) && app.includes("无日期任务不在本周列表"));
ok("勾选不改变归属周", splitWeekTasks([{id:2,title:"周一",due_date:"2026-12-21",done:true}],"2026-12-25").done.length===1);
ok("后端本周取数", core.includes("week_tasks") && core.includes("monday_of(today)"));
ok("快速新建默认今天", app.includes('name="due_date" type="date" value="${today()}"'));
const linkFnSrc = app.slice(app.indexOf("const TASK_LINK_KINDS"), app.indexOf("async function openTaskLink"));
const linkFns = new Function("customCards", linkFnSrc + "; return { taskLinkState, validateTaskLink };")(
  [{id:9,kind:"note",title:"会议备忘"}]);
ok("关联可选无关联保存", linkFns.validateTaskLink("", "").kind === null);
ok("关联URL校验", linkFns.validateTaskLink("url","https://example.com").error === ""
  && linkFns.validateTaskLink("url","javascript:alert(1)").error !== "");
ok("关联文件夹校验", linkFns.validateTaskLink("folder","/Users/me/proj").error === ""
  && linkFns.validateTaskLink("folder","relative/path").error !== "");
ok("关联便签存在校验", linkFns.validateTaskLink("note","9").error === ""
  && linkFns.validateTaskLink("note","404").error !== "");
ok("失效便签关联状态", linkFns.taskLinkState({link_kind:"note",link_target:"404"}).stale === true
  && linkFns.taskLinkState({link_kind:"note",link_target:"9"}).label.includes("会议备忘"));
ok("关联打开三路", app.includes('invoke("open_url"') && app.includes('invoke("open_folder"')
  && app.includes("card-highlight") && app.includes("scrollIntoView"));
ok("关联编辑入口本周+任务页", (app.match(/data-task-edit/g)||[]).length >= 3 && app.includes("taskEditFormHtml"));
ok("创建任务关联可选入口", html.includes('name="link_kind"') && html.includes("无关联（可选）"));
ok("后端关联列与校验", core.includes("link_kind") && core.includes("parse_task_link")
  && core.includes("备忘便签卡不存在"));
ok("日历收紧", css.includes("min-height:35px") && !css.includes("min-height:44px")
  && css.includes("cal-nums-zero") && app.includes("cal-nums-zero"));
ok("多城市复核入口齐全", html.includes('id="weather-city-list"') && app.includes("weather-cities")
  && app.includes("removeWeatherCity"));

// 22 三项：完成去工时 / 快捷入口改名删除 / 天气搜城市添加
ok("完成无工时说法UI", !app.includes("工时（可不填）") && !app.includes("项目（可选）")
  && (app.match(/complete_task/g)||[]).length >= 2 && app.includes('toast("已完成")'));
ok("取消完成照旧", app.includes('invoke("set_task_done", { id, done: false })'));
ok("导出含已完成兜底与失效剔除", core.includes("NOT EXISTS (SELECT 1 FROM records WHERE records.task_id=tasks.id)")
  && core.includes("range_export_auto_record_and_uncheck_stale"));
ok("快捷入口三项改名删除", app.includes("导出工作记录") && !app.includes("写工作记录")
  && !app.includes("区间记录") && !app.includes('data-act="new-record"')
  && css.includes(".tile-grid-3 .tile:last-child"));
ok("写记录页删除导出页保留", !html.includes('id="view-records"') && !html.includes('id="record-form"')
  && html.includes('id="view-range"') && html.includes("导出工作记录")
  && !app.includes("loadRecords"));
ok("天气设置无经纬度输入", !html.includes('name="lat"') && !html.includes('name="lon"')
  && !html.includes('placeholder="纬度"') && html.includes('id="weather-search"'));
const geoSrc = app.slice(app.indexOf("const WEATHER_CITIES_MAX"), app.indexOf("let weatherCities"));
const { parseGeocodingResults } = new Function(geoSrc + "; return { parseGeocodingResults };")();
const geo = parseGeocodingResults({ results: [
  { name: "上海", latitude: 31.2222, longitude: 121.4581, admin1: "上海市", country: "中国" },
  { name: "坏坐标", latitude: 999, longitude: 0 },
  { name: "", latitude: 1, longitude: 1 },
]});
ok("地名搜索解析过滤非法", geo.length === 1 && geo[0].name === "上海"
  && geo[0].label.includes("上海市") && geo[0].lat === 31.2222);
ok("地名搜索空响应", parseGeocodingResults(null).length === 0
  && parseGeocodingResults({}).length === 0 && parseGeocodingResults({results:[]}).length === 0);
ok("搜索点选即添加与失败提示", app.includes("data-weather-pick") && app.includes("addWeatherCity(weatherCities, results[")
  && app.includes("没搜到这个城市") && app.includes("城市搜索失败，请检查网络后重试")
  && !app.includes("手动填经纬度"));

ok("自定义天气卡搜城市点选无经纬度", app.includes('id="card-weather-search"')
  && app.includes("data-card-weather-pick") && app.includes("searchGeocoding(name)")
  && !app.includes('name="lat"') && !app.includes('name="lon"')
  && app.includes("请先搜索并选择城市"));
ok("自定义天气卡旧卡坐标保留", app.includes("sanitizeWeatherCity({ name: p.city, lat: p.lat, lon: p.lon })")
  && app.includes("cardWeatherPick = { city: v.name, lat: v.lat, lon: v.lon }")
  && app.includes("payload = { ...cardWeatherPick }"));
ok("地名搜索设置与卡片共用", (app.match(/await searchGeocoding\(name\)/g) || []).length === 2
  && (app.match(/geocoding-api\.open-meteo\.com/g) || []).length === 1);

// 23 排版轮：多城市同时显示/默认排版/软件网格/多项卡固定高滚动
const fcSrc = app.slice(app.indexOf("const WEATHER_DESC"), app.indexOf("// 多城市天气：settings"));
const { parseCityForecast, weatherCityRows } =
  new Function(fcSrc + "; return { parseCityForecast, weatherCityRows };")();
const fc = parseCityForecast({ current: { temperature_2m: 18.4, weather_code: 1 },
  daily: { temperature_2m_min: [11.2, 9.6], temperature_2m_max: [21.8, 19.1], weather_code: [1, 61] } }, "上海");
ok("预报解析当前+今日明日高低温", fc.temp === 18.4 && fc.lo === 11.2 && fc.hi === 21.8
  && fc.tomorrowLo === 9.6 && fc.tomorrowHi === 19.1);
ok("预报缺daily不编造高低温", parseCityForecast({ current: { temperature_2m: 5, weather_code: 0 } }, "北京").hi === null);
ok("预报坏响应返回null", parseCityForecast(null, "x") === null
  && parseCityForecast({ current: {} }, "x") === null);
const cities3 = [{name:"上海"},{name:"北京"},{name:"广州"}];
const rows3 = weatherCityRows(cities3, [
  {name:"上海",temp:18.4,code:1,lo:11,hi:22,tomorrowLo:10,tomorrowHi:19},
  {name:"北京",temp:3.2,code:0,lo:-2,hi:7,tomorrowLo:-4,tomorrowHi:5},
  {name:"广州",temp:26.1,code:61,lo:21,hi:29,tomorrowLo:20,tomorrowHi:27}]);
ok("三城同时显示行模型", rows3.length === 3 && rows3.every(r => r.ok)
  && rows3.map(r => r.temp).join(",") === "18,3,26"
  && rows3[0].forecast.includes("今日 11~22°") && rows3[0].forecast.includes("明 10~19°"));
const cities6 = ["上海","北京","广州","深圳","成都","西安"].map(name => ({ name }));
const rows6 = weatherCityRows(cities6,
  cities6.slice(0,5).map((c,i) => ({ name:c.name, temp:10+i, code:1, lo:5, hi:15, tomorrowLo:4, tomorrowHi:14 })));
ok("五城以上整齐成行", rows6.length === 6 && rows6.slice(0,5).every(r => r.ok));
ok("单城失败只影响该行", rows6[5].ok === false && rows6[5].desc === "未获取"
  && rows6[0].ok === true);
ok("天气行固定高卡内滚动", css.includes(".weather-row") && css.includes("height:52px")
  && css.includes("max-height:calc(52px*3 + 8px)") && app.includes('class="weather-cities card-scroll"'));
ok("天气单城重试与删城即时消失", app.includes("data-weather-retry") && app.includes("refreshWeather(Number(b.dataset.weatherRetry))")
  && app.includes("renderWeatherCard(); toast(\"城市已删除\")"));
ok("预报请求含daily两天", app.includes("daily=temperature_2m_max,temperature_2m_min,weather_code")
  && app.includes("forecast_days=2"));
ok("默认三列均衡中栏重心", css.includes("grid-template-columns: 240px minmax(380px, 1.6fr) minmax(284px, 1fr)")
  && app.includes('mid: ["tasks", "calendar", "recent"]'));
ok("软件网格固定格两行滚动", css.includes(".app-grid") && css.includes("repeat(auto-fill,minmax(72px,1fr))")
  && css.includes("max-height:calc(86px*2 + 13px)") && css.includes(".app-tile { height:86px")
  && (app.match(/app-grid card-scroll/g) || []).length === 2);
ok("软件名截断悬停全称", css.includes(".tile .tile-name") && app.includes('class="tile-name" title="${esc(sc.name)}"'));
ok("添加软件按钮固定卡底", app.includes('class="card-add-btn" id="app-add-toggle"')
  && app.indexOf("app-grid card-scroll") < app.indexOf('id="app-add-toggle"'));
ok("多项卡卡内滚动类齐全", (app.match(/card-scroll/g) || []).length >= 7
  && css.includes(".week-scroll { max-height:330px") && css.includes(".todo-scroll")
  && css.includes(".link-list") && css.includes("max-height:calc(54px*4 + 18px)"));
ok("链接添加按钮在滚动列表外", app.indexOf('class="link-list card-scroll"') < app.indexOf('data-link-add'));
ok("待办添加框在滚动列表外", app.indexOf("todo-scroll") < app.indexOf("data-todo-form"));
ok("本周快速新建在滚动区外", app.indexOf("week-scroll") < app.indexOf('id="quick-task-form"'));
ok("便签片段固定高", css.includes(".note-area") && css.includes("height:124px")
  && css.includes("max-height:168px"));
ok("滚动区不触发卡片拖拽", app.includes(".card-scroll,.note-area,.snippet-text")
  && css.includes("touch-action:pan-y"));
ok("长名悬停全称多处", app.includes('class="task-title ${t.done ? "done-text" : ""}" title=')
  && app.includes('class="wc-name" title=') && app.includes("todo-text")
  && app.includes('class="folder-path"'));

// 内存优化：模糊仅有背景时、背景 Blob URL 共用解码、预览懒挂载、头像下采样、缓存释放
ok("模糊仅有背景图时启用", css.includes("body.has-bg .card {")
  && !/\n\.card \{[^}]*backdrop-filter/.test(css));
ok("背景BlobURL共用解码", app.includes("URL.createObjectURL(blob)")
  && app.includes("URL.revokeObjectURL(currentBgObjectUrl)"));
ok("背景预览仅设置页挂载", app.includes("currentView === \"settings\" && !!currentBgDisplayUrl")
  && app.includes("syncBgPreview()"));
ok("背景原图位图释放", app.includes("bmp.close?.()"));
ok("头像下采样256", app.includes("AVATAR_MAX_EDGE = 256") && app.includes("downsampleAvatar(file)"));
ok("旧大头像一次性缩小", app.includes("profileAvatarData.length > 160_000"));
ok("软件列表关闭释放缓存", app.includes("installedCache = null;"));
ok("时钟隐藏时不刷新", app.includes('document.hidden || currentView !== "home"'));
ok("任务页默认今天日期", app.includes("dueInput.value = today()")
  && app.includes('dueDate: fd.get("due_date") || today()'));

// 任务16 去冗余：死代码删除与共用抽取（防回潮）
const tauri = readFileSync(root+"src-tauri/src/lib.rs","utf8");
ok("死清理注册表已删", !app.includes("onCleanup") && !app.includes("viewCleanups"));
ok("未用CSS已删", !css.includes(".zone-toggle") && !css.includes(".weather-icon") && !css.includes(".card-section"));
ok("未用命令已删", !tauri.includes("calendar_month") && !tauri.includes("fn list_records")
  && !core.includes("fn update_record") && !core.includes("fn delete_record"));
ok("home只查本周任务", core.includes("pub fn home(&self, today: &str)")
  && !core.includes("FeedItem") && !app.includes("feedPage"));
ok("settings读写共用", app.includes("const getSetting =")
  && app.split('invoke("get_setting"').length === 2 && app.split('invoke("set_setting"').length === 2);
ok("任务关联表单共用", app.includes("function syncLinkFields(form)") && app.includes("function readTaskLink(fd)"));

// 任务18 v0.1.1 三端包
const wf = readFileSync(root+".github/workflows/build.yml","utf8");
const conf = readFileSync(root+"src-tauri/tauri.conf.json","utf8");
ok("版本号0.1.1一致", conf.includes('"version": "0.1.1"')
  && readFileSync(root+"src-tauri/Cargo.toml","utf8").includes('version = "0.1.1"')
  && readFileSync(root+"crates/core/Cargo.toml","utf8").includes('version = "0.1.1"'));
ok("三端构建job", wf.includes("build-macos:") && wf.includes("build-windows:")
  && wf.includes("build-linux:") && wf.includes("macos-26-intel")
  && wf.includes("windows-latest") && wf.includes("ubuntu-latest")
  && wf.includes("branches: [main, dev]"));
ok("三端产物命名", wf.includes("personal-workbench-macos")
  && wf.includes("personal-workbench-windows") && wf.includes("personal-workbench-linux"));
ok("Windows文件夹关联路径", core.includes("win_abs"));

// 任务24 英文包名+中英切换+Mac验证+性能
ok("英文包名bundle id不变", conf.includes('"productName": "Personal Workbench"')
  && conf.includes('"title": "Personal Workbench"')
  && conf.includes('"identifier": "com.nexs-wang.personal-workbench"')
  && html.includes("<title>Personal Workbench</title>"));
ok("语言设置入口默认中文", html.includes('id="ui-language"')
  && html.includes('<option value="zh" selected>中文</option>')
  && html.includes('<option value="en">English</option>')
  && app.includes('getSetting("ui_language")') && app.includes('setSetting("ui_language", uiLang)')
  && app.includes('let uiLang = "zh"'));
{
  const i18n = readFileSync(root+"src/i18n.js","utf8");
  const win = {};
  new Function("window", i18n)(win);
  const dict = win.WB_EN;
  ok("词典覆盖核心界面", dict["本周任务列表"] === "This week's tasks"
    && dict["导出工作记录"] === "Export work records"
    && dict["设置"] === "Settings" && Object.keys(dict).length > 250);
  // 实测 tr/esc：英文模式界面短语翻译，用户数据（esc 编码）不误译
  const trSrc = app.slice(app.indexOf("let uiLang"), app.indexOf("function toast"));
  const fns = new Function("window", trSrc + "; return { tr, esc, setLang: (v) => { uiLang = v; } };")({ WB_EN: dict });
  ok("中文默认不翻译", fns.tr("本周任务列表") === "本周任务列表");
  fns.setLang("en");
  const userTitle = "已完成";
  const htmlOut = fns.tr(`<span>已完成</span><span>${fns.esc(userTitle)}</span>`);
  ok("英文界面翻译且用户数据不误译", fns.tr("本周任务列表") === "This week's tasks"
    && htmlOut.includes("<span>Done</span>") && htmlOut.includes("&#x5df2;")
    && !htmlOut.includes("<span>已完成</span>"));
}
ok("导出语言参数", app.includes("lang: uiLang") && tauri.includes("range_report_lang")
  && core.includes("pub fn range_report_lang"));
ok("Mac CI验证包名签名去隔离", wf.includes("Personal Workbench.app")
  && wf.includes("CFBundleIdentifier") && wf.includes("codesign --verify --deep --strict")
  && wf.includes("xattr -dr com.apple.quarantine") && wf.includes("spctl --assess"));
ok("性能索引与FTS", core.includes("idx_tasks_list") && core.includes("tasks_fts")
  && core.includes("tokenize='trigram'") && core.includes("PRAGMA user_version=1")
  && core.includes("COUNT(*) OVER()"));
ok("首屏并行加载", app.includes("Promise.all([") && app.includes("loadCustomCards(), loadCardStyle()"));

// 任务25 图标提交进仓库：干净克隆可直接编译（此前图标只在 CI 生成，本地缺 32x32.png 报错）
{
  const icons = JSON.parse(conf).bundle.icon;
  const want = { "icons/32x32.png": 32, "icons/128x128.png": 128, "icons/128x128@2x.png": 256, "icons/icon.png": 512 };
  ok("tauri配置图标清单", JSON.stringify([...icons].sort()) === JSON.stringify(Object.keys(want).sort()));
  for (const [rel, size] of Object.entries(want)) {
    const path = root + "src-tauri/" + rel;
    const png = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
    ok(`图标已提交 ${rel}`, png.length > 24
      && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      && png.readUInt32BE(16) === size && png.readUInt32BE(20) === size);
  }
  ok("图标不再被gitignore", !readFileSync(root + ".gitignore", "utf8").includes("icons/*.png"));
  ok("CI用仓库图标构建", !wf.includes("make_icons.py"));
  ok("README写明图标已提交", readFileSync(root + "README.md", "utf8").includes("已提交进仓库")
    && readFileSync(root + "README.en.md", "utf8").includes("committed to the repository"));
}

// dmg 独立包：mac 产物只传 dmg，不传裸 .app（否则 zip 结构与 README 拖拽路径不一致）
ok("Mac产物只传dmg", wf.includes("bundle/dmg/*.dmg")
  && !wf.includes("bundle/macos/*.app"));
ok("README首次打开与dmg一致", readFileSync(root + "README.md", "utf8").includes("不要直接运行解压出来的 App")
  && readFileSync(root + "README.en.md", "utf8").includes("Do not run an app directly from the unzipped files"));

console.log(`\nselftest: ${n} passed`);
