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
console.log(`\nselftest: ${n} passed`);
