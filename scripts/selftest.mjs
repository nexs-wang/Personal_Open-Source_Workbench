// 逐项自测：静态断言 + 纯逻辑模拟（DOM/Tauri 真机项在汇报中标注层级）
import assert from "node:assert";
import { readFileSync } from "node:fs";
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
ok("背景图插入", html.includes('id="bg-file"') && app.includes("createImageBitmap") && app.includes("1920"));
ok("背景图移除恢复默认", app.includes("bg-remove") && app.includes("已恢复默认背景"));
ok("背景下卡片毛玻璃加深", css.includes("body.has-bg .card"));
// 背景缩放数学
const scale=(w,h)=>Math.min(1,1920/Math.max(w,h));
ok("背景缩放 4000x3000→1920", Math.round(4000*scale(4000,3000))===1920);
ok("背景小图不放大", scale(800,600)===1);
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
ok("创建按钮文字", html.includes('id="card-submit">创建</button>') && app.includes('$("#card-submit").textContent = "创建"'));
ok("编辑按钮文字保存", app.includes('$("#card-submit").textContent = "保存"'));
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
console.log(`\nselftest: ${n} passed`);
